import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";

/** A press held this long starts to repeat, and repeats this often. */
const HOLD_MS = 400;
const REPEAT_MS = 80;

export type Hold = { press: () => void; release: () => void; click: (detail: number) => void };

/**
 * A button that steps once for a press and goes on stepping while it is held. `step` says whether there is more to go: a
 * hold ends by itself at the end of the scale.
 */
export function createHold(step: () => boolean): Hold {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let repeated = false;
  const again = (): void => {
    repeated = true;
    if (step()) timer = setTimeout(again, REPEAT_MS);
  };
  return {
    press() {
      clearTimeout(timer);
      repeated = false;
      timer = setTimeout(again, HOLD_MS);
    },
    release: () => clearTimeout(timer),
    click(detail) {
      // The click that ends a hold is no press of its own. One from a key or a screen reader has a detail of 0.
      if (detail === 0 || !repeated) step();
      repeated = false;
    },
  };
}

type HoldHandlers = {
  onPointerDown: (event: PointerEvent) => void;
  onPointerUp: () => void;
  onPointerLeave: () => void;
  onPointerCancel: () => void;
  onContextMenu: (event: MouseEvent) => void;
  onClick: (event: MouseEvent) => void;
};

/** What a button needs to step once for a press and to go on stepping while it is held. */
export function useHold(step: () => boolean): HoldHandlers {
  const latest = useRef(step);
  useEffect(() => {
    latest.current = step;
  });
  const [hold] = useState(() => createHold(() => latest.current()));
  useEffect(() => hold.release, [hold]);
  return {
    onPointerDown: (event) => {
      if (event.button === 0) hold.press();
    },
    onPointerUp: hold.release,
    onPointerLeave: hold.release,
    onPointerCancel: hold.release,
    // A long press on a touch screen would open a menu and end the hold.
    onContextMenu: (event) => event.preventDefault(),
    onClick: (event) => hold.click(event.detail),
  };
}
