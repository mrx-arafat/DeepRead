import { useLayoutEffect } from "react";
import type { RefObject } from "react";

const PINCHED = 1.01;

/**
 * Tells a sheet at the foot of a phone's window what is left of the window while the keyboard is up: `--view-top` and
 * `--view-bottom` are how much of it is hidden above and below. A browser moves neither edge of the page for its keyboard.
 * What is being written stays in view with its buttons when the room changes.
 */
export function useKeyboardRoom(sheet: RefObject<HTMLElement | null>, on: boolean): void {
  useLayoutEffect(() => {
    const box = sheet.current;
    const viewport = window.visualViewport;
    if (!on || !box || !viewport) return;
    const measure = (): void => {
      // A pinch also makes the view smaller than the window, and has no keyboard to stand on.
      const pinched = viewport.scale > PINCHED;
      box.style.setProperty("--view-top", `${pinched ? 0 : Math.max(0, Math.round(viewport.offsetTop))}px`);
      box.style.setProperty("--view-bottom", `${pinched ? 0 : Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop))}px`);
    };
    const resize = (): void => {
      measure();
      const active = document.activeElement;
      if (viewport.scale <= PINCHED && box.contains(active)) active?.closest("form, .why-editor")?.scrollIntoView({ block: "nearest" });
    };
    measure();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", measure);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", measure);
    };
  }, [sheet, on]);
}
