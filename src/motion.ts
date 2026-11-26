/** How a programmatic scroll should move: instantly for a reader who asked their device for less motion, smoothly otherwise. */
export function scrollBehavior(): ScrollBehavior {
  const reduced = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return reduced ? "auto" : "smooth";
}
