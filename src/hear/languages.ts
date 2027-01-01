// The languages a reader can speak in, and which of them stand in sight.
import type { HearLang } from "../../shared/hear.ts";

/** Each language as its own speakers write it: the one who picks it reads that name. */
export const SPOKEN: Record<HearLang, string> = {
  en: "English",
  bn: "বাংলা",
  hi: "हिन्दी",
  ur: "اردو",
  ar: "العربية",
  es: "Español",
  fr: "Français",
  id: "Indonesia",
  tr: "Türkçe",
};

export const isHearLang = (value: unknown): value is HearLang => typeof value === "string" && Object.hasOwn(SPOKEN, value);

/**
 * The languages whose words are often enough misheard that a question spoken in one is shown first, and sent only when
 * the reader says so, where one in any other language goes by itself (reader/useListenAsk.ts).
 */
export const LOOKED_OVER: ReadonlySet<string> = new Set<HearLang>(["bn"]);

/** The language to listen in: the one used last on this device while the server still understands it, else English. */
export function listenIn(offered: readonly HearLang[], last: HearLang | null): HearLang | null {
  if (last && offered.includes(last)) return last;
  return offered.includes("en") ? "en" : (offered[0] ?? null);
}

/**
 * The reader's own language, from the reader's settings. Read from where prefs.ts keeps them and not through that
 * module: it needs a window to load, and a card with a microphone is also drawn where there is none (the cards' tests).
 */
export function ownLang(): string {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem("deepread.prefs") ?? "{}");
    const lang = kept && typeof kept === "object" && "lang" in kept ? kept.lang : null;
    return typeof lang === "string" ? lang : "en";
  } catch {
    return "en";
  }
}

/**
 * The languages to show at once, in the server's order: two or three are all shown. Of more, the one being heard,
 * English and the reader's own; the rest are one tap away.
 */
export function inSight(offered: readonly HearLang[], now: HearLang, own: string): HearLang[] {
  if (offered.length <= 3) return [...offered];
  return offered.filter((lang) => lang === now || lang === "en" || lang === own);
}
