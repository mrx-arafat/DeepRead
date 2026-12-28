// When a scroll is a reader hurrying through the book, not reading on in it.

export type ScrollPoint = { at: number; y: number };
/** The last moment of one scroll going one way, oldest first. */
export type Burst = readonly ScrollPoint[];
export type Way = "start" | "end";

/** The moment looked at, in ms. */
const MOMENT_MS = 700;
/** Screens moved in that moment. A swipe or a press of Space while reading moves one at most. */
const SCREENS = 1.2;

/** The burst with the point the page has scrolled to now. It begins again when the reader rests or turns round. */
export function burstAfter(burst: Burst, point: ScrollPoint, screen: number): Burst {
  const last = burst.at(-1);
  // More than a screen in one step is no hand: a chapter was put above the reader, or the page jumped.
  if (!last || Math.abs(point.y - last.y) > screen) return [point];
  // From rest, the first step counts from where the page rested.
  if (point.at - last.at > MOMENT_MS) return [{ at: point.at, y: last.y }, point];
  const step = point.y - last.y;
  const so = last.y - burst[0]!.y;
  if (step * so < 0) return [last, point];
  return [...burst.filter((one) => point.at - one.at <= MOMENT_MS), point];
}

/** Which way the reader is hurrying, or null when they are not. */
export function fastWay(burst: Burst, screen: number): Way | null {
  const first = burst[0];
  const last = burst.at(-1);
  if (!first || !last || Math.abs(last.y - first.y) < SCREENS * screen) return null;
  return last.y > first.y ? "end" : "start";
}
