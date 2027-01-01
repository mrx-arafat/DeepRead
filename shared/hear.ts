// Speaking instead of typing: what the page and the server agree on. The page records, cuts the sound at the speaker's
// pauses and sends one phrase at a time; the server has the hearing box turn it into words, and keeps neither.
import type { LangCode } from "./types.ts";

/** A phrase is sent as 16-bit samples, low byte first, one channel, this many a second. */
export const HEAR_RATE = 16_000;
/** The longest phrase the server takes. The page cuts sooner, at a pause or at 12 s. */
export const HEAR_MAX_SECONDS = 15;

/** GET /api/hear: the languages this server understands. None when it has no hearing box: the page then offers no Speak. */
export type HearOffer = { languages: HearLang[] };
/** POST /api/hear?lang=: what was said. Empty when nothing was understood. */
export type Heard = { text: string };
/** A language that can be spoken: English, or one of those DeepRead translates into. */
export type HearLang = "en" | LangCode;
