/**
 * Is a menu, a dialog or a dropdown's list open? Then Escape is for that, not for the page under it.
 * `:is()` leaves out what a browser does not know (`:open`). Safari before iOS 17 has no popovers and may throw on
 * `:popover-open`, so ask it less there. An open panel is marked there instead (panel.ts).
 */
export function overlayOpen(): boolean {
  try {
    return document.querySelector(":is(:popover-open, [data-panel-open], dialog[open], select:open)") !== null;
  } catch {
    return document.querySelector("dialog[open], [data-panel-open]") !== null;
  }
}
