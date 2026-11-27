/**
 * Whether a profile's badge only says the name again (the admin's profile is named "Admin" and carries the "Admin" badge).
 * A screen reader would read "Admin Admin", so the badge is hidden from it; the eye still gets the mark.
 */
export function badgeRepeatsName(name: string, badge: string | null): boolean {
  return badge !== null && badge.trim().toLowerCase() === name.trim().toLowerCase();
}
