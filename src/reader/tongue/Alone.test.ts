import { afterEach, expect, it, vi } from "vitest";
import { showStart } from "../cardPlace.ts";
import { toggleOriginal } from "./Alone.tsx";
import { openOriginal } from "./covered.ts";

vi.mock("react-dom", () => ({ flushSync: (change: () => void) => change() }));
vi.mock("../cardPlace.ts", () => ({ showStart: vi.fn() }));

afterEach(() => {
  openOriginal(null);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

/** A paragraph whose English opens with these animations. The one open above it closes, which takes it 200 px up. */
function press(animations: { finished: Promise<unknown> }[]): string[] {
  const steps: string[] = [];
  const box = vi.fn(() => ({ top: 300 })).mockReturnValueOnce({ top: 500 });
  const words = {};
  const sheet = { getAnimations: () => animations, querySelector: () => words };
  const translated = { getBoundingClientRect: () => ({ top: 500 }) };
  const pair = { isConnected: true, hasAttribute: () => true, getBoundingClientRect: box, querySelector: (part: string) => (part === ".original" ? sheet : translated) };
  vi.stubGlobal("document", { getElementById: () => ({ parentElement: pair }), documentElement: { dataset: {} } });
  vi.stubGlobal("getComputedStyle", () => ({ position: "static", lineHeight: "30px" }));
  vi.stubGlobal("window", { scrollBy: ({ top }: { top: number }) => steps.push(`held ${top}`), matchMedia: () => ({ matches: true }), addEventListener: () => {} });
  vi.mocked(showStart).mockImplementation(() => void steps.push("English shown"));
  toggleOriginal("c1-b1");
  return steps;
}
const settled = () => new Promise((done) => setTimeout(done, 0));

it("should bring the English into view after the pressed paragraph was held in its place, with motion off", async () => {
  const steps = press([]);
  await settled();
  expect(steps).toEqual(["held -200", "English shown"]);
});

it("should wait for the paper to part, with motion on", async () => {
  let parted = () => {};
  const steps = press([{ finished: new Promise<void>((done) => (parted = done)) }]);
  await settled();
  expect(steps).toEqual(["held -200"]);
  parted();
  await settled();
  expect(steps).toEqual(["held -200", "English shown"]);
});
