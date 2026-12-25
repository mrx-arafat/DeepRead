/**
 * Whether this browser can mark words on the page without touching them. Without it (Safari before 17.2) there is no
 * mark for Pacer and no softer ink for Skim; Flash shows its words itself, and works.
 */
export const CAN_MARK = typeof CSS !== "undefined" && "highlights" in CSS;
