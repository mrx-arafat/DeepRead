// `overscroll-behavior: contain` keeps a panel that is pulled past its end from moving the page behind it. Safari knows it
// from iOS 16. Before that the finger is stopped here, and only there: a panel in front of the page, at its end.

/** The boxes around `target` that scroll up and down, as far as the panel in front of the page they are in; none for the page's own. */
function scrollersInFront(target: EventTarget | null): Element[] {
  const boxes: Element[] = [];
  for (let element = target instanceof Element ? target : null; element; element = element.parentElement) {
    const { overflowY, position } = getComputedStyle(element);
    if ((overflowY === "auto" || overflowY === "scroll") && element.scrollHeight > element.clientHeight) boxes.push(element);
    if (position === "fixed") return boxes;
  }
  return [];
}

/** Whether `box` can still go the way of a finger that has moved `by` px, down above 0. A pixel is left for rounding. */
const canFollow = ({ scrollTop, scrollHeight, clientHeight }: Element, by: number): boolean => (by > 0 ? scrollTop > 0 : scrollTop + clientHeight < scrollHeight - 1);

/** Keeps the page still behind an open panel, in a browser that cannot do so by itself. Called once, as the app starts. */
export function keepPageStill(): void {
  if (CSS.supports("overscroll-behavior", "contain")) return;
  let from = { x: 0, y: 0 };
  let boxes: Element[] = [];
  window.addEventListener(
    "touchstart",
    ({ target, touches }) => {
      const [finger, second] = touches;
      // Two fingers make the page bigger.
      boxes = finger && !second ? scrollersInFront(target) : [];
      if (finger) from = { x: finger.clientX, y: finger.clientY };
    },
    { passive: true },
  );
  window.addEventListener(
    "touchmove",
    (event) => {
      const [finger] = event.touches;
      if (!finger || boxes.length === 0 || !event.cancelable) return;
      const by = finger.clientY - from.y;
      if (Math.abs(by) > Math.abs(finger.clientX - from.x) && !boxes.some((box) => canFollow(box, by))) event.preventDefault();
    },
    { passive: false },
  );
}
