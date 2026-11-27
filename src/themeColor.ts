import type { Prefs } from "./prefs.ts";

/**
 * The browser's own bar (a phone's status bar, the address bar's tint) takes the colour of the page paper, so the page
 * seems to run to the top of the screen. These are the reader's `--paper` for each theme in styles.css.
 */
export const THEME_COLORS: Record<Prefs["theme"], string> = {
  light: "#ffffff",
  sepia: "#f6efdf",
  dark: "#15171b",
};

/** The bar colour for a theme attribute; before prefs have set one (or with a value this version does not know) the device's own light or dark decides. */
export function themeColor(theme: string | undefined, prefersDark: boolean): string {
  return Object.hasOwn(THEME_COLORS, theme ?? "") ? THEME_COLORS[theme as Prefs["theme"]] : prefersDark ? THEME_COLORS.dark : THEME_COLORS.light;
}
