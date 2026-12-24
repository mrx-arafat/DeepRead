/**
 * Is a menu, a dialog or a dropdown's list open? Then Escape is for that, not for the page under it.
 * `:is()` leaves out what a browser does not know (`:open`). Safari before iOS 17 has no popovers and may throw on
 * `:popover-open`, so ask it less there.
 */
export function overlayOpen(): boolean {
  try {
    return document.querySelector(":is(:popover-open, dialog[open], select:open)") !== null;
  } catch {
    return document.querySelector("dialog[open]") !== null;
  }
}
