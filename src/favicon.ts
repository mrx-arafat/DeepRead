import { useEffect } from "react";
import type { Prefs } from "./prefs.ts";

/** The ground the mark stands on in each theme: the same near-black, warmer in sepia. */
const GROUND: Record<Prefs["theme"], string> = { light: "#17130e", sepia: "#2b1f14", dark: "#0e0c09" };

// The mark is a D that goes inward, level by level. Mark.tsx draws it in the pages, and public/favicon.svg, which the page starts with, draws it too.
export const OUTER = "M14 10H46C72 10 90 27 90 50S72 90 46 90H14Z";
export const MIDDLE = "M30 26H46C62 26 73 36 73 50S62 74 46 74H30Z";
export const CORE = "M42 40H47C55 40 60 44 60 50S55 60 47 60H42Z";

/** The icon for a theme: the mark in cream and gold on the theme's ground. */
export function faviconSvg(theme: Prefs["theme"]): string {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
    `<rect width="32" height="32" rx="6.5" fill="${GROUND[theme]}"/>` +
    '<g transform="translate(2.7 3.2) scale(.256)" fill="none" stroke="#ece6da" stroke-linejoin="round">' +
    `<path d="${OUTER}" stroke-width="8"/>` +
    `<path d="${MIDDLE}" stroke-width="6.5" stroke-opacity=".62"/>` +
    `<path d="${CORE}" fill="#e0a95a" stroke="none"/>` +
    "</g></svg>"
  );
}

export const faviconHref = (theme: Prefs["theme"]): string => `data:image/svg+xml,${encodeURIComponent(faviconSvg(theme))}`;

/** Keeps the tab's icon on the ground of the reader's theme: the file the page starts with is the light one. */
export function useFavicon(theme: Prefs["theme"]): void {
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]');
    if (link) link.href = faviconHref(theme);
  }, [theme]);
}
