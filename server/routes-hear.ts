// Speaking instead of typing, over HTTP: the languages this server understands, and one phrase of a reader's voice
// turned into words by the hearing box (hear.ts). The page cuts the sound at the speaker's pauses and sends a phrase at
// a time. Nothing said is kept or logged here: no sound and no words.
import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HEAR_MAX_SECONDS, HEAR_RATE } from "../shared/hear.ts";
import type { Heard, HearOffer } from "../shared/hear.ts";
import type { AppEnv } from "./app-env.ts";
import { HearBusy, HearUnavailable } from "./hear.ts";
import type { Hear } from "./hear.ts";
import { apiError, invalidBody } from "./http.ts";
import { createRateLimit } from "./rate-limit.ts";
import type { RateWindow } from "./rate-limit.ts";

/** Two bytes for each sample. */
const BYTES_A_SECOND = HEAR_RATE * 2;
const MAX_BYTES = HEAR_MAX_SECONDS * BYTES_A_SECOND;
/** The shortest sound that can hold a word. The page sends none shorter: it keeps 0.3 s from before the voice began. */
const MIN_SECONDS = 0.3;
const BODY_HELP = `send one phrase as 16-bit samples, low byte first, one channel, ${HEAR_RATE} a second, from ${MIN_SECONDS} to ${HEAR_MAX_SECONDS} seconds of it.`;

/**
 * How many phrases one reader may have turned into words: someone who speaks fast, in short phrases, sends about 20 a
 * minute, so nobody who is speaking meets the first number, and the second is half an hour of speaking in an hour. Past
 * them the reader types for a minute. Each phrase is work for the hearing box, which every reader shares.
 */
export const HEAR_LIMITS: RateWindow[] = [
  { limit: 40, windowMs: 60_000 },
  { limit: 600, windowMs: 60 * 60_000 },
];

/**
 * How long a phrase may take from when it has arrived. Past it the reader is told, and can say it again or type: words
 * that come later than this are no help to someone who is speaking.
 */
export const HEAR_ANSWER_MS = 20_000;

const unavailable = (c: Context): Response =>
  apiError(c, 503, "hear_unavailable", "Speech cannot be turned into words just now. Type instead, or try again in a moment.");

/** `answerMs` is HEAR_ANSWER_MS unless a test has less time. */
export function hearRoutes(deps: { hear?: Hear; answerMs?: number }): Hono<AppEnv> {
  const { hear } = deps;
  const answerMs = deps.answerMs ?? HEAR_ANSWER_MS;
  const routes = new Hono<AppEnv>();

  // Every server answers this, also one without a hearing box: the page offers to speak only in the languages named.
  routes.get("/hear", (c) => {
    // The answer changes when the hearing box comes, goes or learns a language: it is never one from before.
    c.header("Cache-Control", "no-store");
    return c.json({ languages: hear?.languages() ?? [] } satisfies HearOffer);
  });

  if (!hear) {
    routes.post("/hear", (c) => apiError(c, 404, "hear_off", "This server does not turn speech into words. Type instead."));
    return routes;
  }

  // By who is signed in (the admin when viewing as someone), or everyone together on a server without profiles.
  const spoken = createRateLimit(HEAR_LIMITS);
  const phraseLimit = bodyLimit({
    maxSize: MAX_BYTES,
    onError: (c) => apiError(c, 413, "hear_too_long", `That was too long to hear in one piece. Say it in parts of up to ${HEAR_MAX_SECONDS} seconds.`),
  });

  routes.post("/hear", phraseLimit, async (c) => {
    const offered = hear.languages();
    // The hearing box is not there just now: no language is refused for that.
    if (offered.length === 0) return unavailable(c);
    const lang = offered.find((one) => one === c.req.query("lang"));
    if (!lang) return apiError(c, 400, "hear_lang", "Speaking in that language is not offered here. Pick another language.", `Pick one of: ${offered.join(", ")}.`);
    const sound = new Uint8Array(await c.req.arrayBuffer());
    if (sound.length < MIN_SECONDS * BYTES_A_SECOND || sound.length % 2 !== 0) return invalidBody(c, BODY_HELP);

    const who = c.var.session?.actor.id ?? "";
    if (!spoken.take(who, Date.now())) {
      c.header("Retry-After", "60");
      return apiError(c, 429, "hear_over_limit", "That was a lot of speaking in a short while. Type for a minute, then speak again.");
    }

    // The reader stops waiting when they cancel or leave the page, and this server when it has taken too long.
    const gone = c.req.raw.signal;
    const late = new AbortController();
    const tooLong = setTimeout(() => late.abort(), answerMs);
    try {
      const text = await hear.phrase(lang, sound, AbortSignal.any([gone, late.signal]));
      return c.json({ text } satisfies Heard);
    } catch (error) {
      if (error instanceof HearBusy) {
        c.header("Retry-After", "2");
        return apiError(c, 503, "hear_busy", "Many people are speaking just now. Try again in a moment.");
      }
      if (error instanceof HearUnavailable) {
        // Expected now and then: the hearing box is another machine. The log says why, and never what was said.
        console.warn(`speech was not turned into words: ${error.message}`);
        return unavailable(c);
      }
      // 499, "client closed request": nobody is there to read the words.
      if (gone.aborted) return new Response(null, { status: 499 });
      if (late.signal.aborted) {
        console.warn(`speech was not turned into words: a phrase of ${(sound.length / BYTES_A_SECOND).toFixed(1)} s had no answer in ${answerMs / 1000} s`);
        return apiError(c, 503, "hear_late", "That took too long to turn into words. Say it again, or type it.");
      }
      throw error;
    } finally {
      clearTimeout(tooLong);
    }
  });

  return routes;
}
