/** Is a menu or dialog open? Safari before iOS 17 has no popovers and throws on `:popover-open`, so ask it less there. */
export function overlayOpen(): boolean {
  try {
    return document.querySelector(":popover-open, dialog[open]") !== null;
  } catch {
    return document.querySelector("dialog[open]") !== null;
  }
}
