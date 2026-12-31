import type { MouseEvent } from "react";

// A panel that opens over the page: the settings, the voice, the other chats. The browser opens and closes it (a
// popover). Safari before iOS 17 has no popovers. There this does the same work: the panel closes by its button, by a
// press outside it and by Escape, the keyboard goes in and comes back, and one is open at a time. An open one carries
// `data-panel-open`, for the styles (`:popover-open` is not known there).

/** Asked each time, of the method itself: a browser may know the selector and not the rest. */
const hasPopovers = (): boolean => typeof HTMLElement === "undefined" || "showPopover" in HTMLElement.prototype;

const OPEN = "data-panel-open";
const FIRST = "button, input, select, textarea, a[href]";

let shown: { panel: HTMLElement; opener: HTMLElement | null; listening: AbortController } | null = null;

/** Whether the panel is open, in every browser. */
export const panelOpen = (panel: Element): boolean => (hasPopovers() ? panel.matches(":popover-open") : panel.hasAttribute(OPEN));

function mark(panel: HTMLElement, open: boolean): void {
  if (open) panel.setAttribute(OPEN, "");
  else panel.removeAttribute(OPEN);
  for (const button of document.querySelectorAll(`[popovertarget="${panel.id}"]`)) button.setAttribute("aria-expanded", String(open));
}

/** Told the way a popover tells it, so whoever listens for one hears this too. */
const tell = (panel: HTMLElement, newState: "open" | "closed"): void =>
  void panel.dispatchEvent(Object.assign(new Event("toggle"), { oldState: newState === "open" ? "closed" : "open", newState }));

function hide(panel: HTMLElement): void {
  if (shown?.panel !== panel) return;
  const { opener, listening } = shown;
  shown = null;
  listening.abort();
  const inside = document.activeElement as HTMLElement | null;
  // Closed before the keyboard goes back, as a popover is: a run that Start has just begun stops for an open panel.
  mark(panel, false);
  // A finger's press gives a button no focus in Safari: then it is let go.
  if (inside && panel.contains(inside)) {
    if (opener) opener.focus({ preventScroll: true });
    else inside.blur();
  }
  tell(panel, "closed");
}

function show(panel: HTMLElement, pressed?: HTMLElement): void {
  if (shown?.panel === panel) return;
  if (shown) hide(shown.panel);
  const active = document.activeElement;
  const opener = pressed ?? (active && active !== document.body ? (active as HTMLElement) : null);
  const listening = new AbortController();
  const heard = { capture: true, signal: listening.signal };
  shown = { panel, opener, listening };

  // Its own button is not outside: the press there closes it, or it would close and open again.
  const outside = ({ target }: Event): boolean =>
    !panel.contains(target as Node) && !(target as Element).closest?.(`[popovertarget="${panel.id}"], [aria-controls="${panel.id}"]`);
  // Down and up again, as with a popover: a finger that scrolls the page behind closes nothing.
  let pressing = false;
  document.addEventListener("pointerdown", (event) => void (pressing = outside(event)), heard);
  document.addEventListener("pointercancel", () => void (pressing = false), heard);
  document.addEventListener("pointerup", (event) => {
    if (pressing && outside(event)) hide(panel);
  }, heard);
  // Before the page hears it, which would close what lies under the panel as well.
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    hide(panel);
  }, heard);

  mark(panel, true);
  if (!panel.contains(document.activeElement)) panel.querySelector<HTMLElement>(FIRST)?.focus({ preventScroll: true });
  tell(panel, "open");
}

/** The `ref` of an element with `popover`. Where the browser has no popovers it gets the two methods it lacks. */
export function aPanel(panel: HTMLElement | null): (() => void) | undefined {
  if (!panel || hasPopovers()) return;
  panel.showPopover = () => show(panel);
  panel.hidePopover = () => hide(panel);
  return () => {
    if (shown?.panel !== panel) return;
    shown.listening.abort();
    shown = null;
  };
}

/** What a button needs to open and close the panel with this id. */
export const panelButton = (id: string): { popoverTarget: string; onClick: (event: MouseEvent<HTMLButtonElement>) => void } => ({
  popoverTarget: id,
  onClick: (event) => {
    if (hasPopovers()) return;
    event.preventDefault();
    const panel = document.getElementById(id);
    if (!panel) return;
    if (panelOpen(panel)) hide(panel);
    else show(panel, event.currentTarget);
  },
});
