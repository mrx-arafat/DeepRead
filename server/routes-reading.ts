import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { DAY_SECONDS, DAYS_KEPT, isDay, MAX_DAY_WORDS } from "../shared/readingDays.ts";
import type { ReadingDay, ReadingState } from "../shared/readingDays.ts";
import type { AppEnv } from "./app-env.ts";
import { apiError, invalidBody, isRecord, readJsonObject } from "./http.ts";
import { revalidatedJson } from "./routes-books.ts";

const DEVICE = /^[a-z0-9-]{8,40}$/;
const FIELDS: Record<keyof ReadingDay, true> = { day: true, device: true, read: true, listened: true, words: true };

const isCount = (value: unknown, most: number): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= most;

/** A device's total for a day in a request body, or null when it is not exactly one. */
function readDay(value: unknown): ReadingDay | null {
  if (!isRecord(value) || !Object.keys(value).every((key) => Object.hasOwn(FIELDS, key))) return null;
  const { day, device, read, listened, words } = value;
  if (!isDay(day) || typeof device !== "string" || !DEVICE.test(device)) return null;
  if (!isCount(read, DAY_SECONDS) || !isCount(listened, DAY_SECONDS) || !isCount(words, MAX_DAY_WORDS)) return null;
  return { day, device, read, listened, words };
}

/** Your reading: how long the reader read on each day, for that reader alone. */
export function readingRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  // The admin reading as someone sees their books, but not this.
  routes.use(async (c, next) => {
    const { session } = c.var;
    if (session && session.actor.id !== session.profile.id) return apiError(c, 403, "reading_private", "How much someone reads is for that reader alone.");
    return next();
  });

  routes.get("/", async (c) => revalidatedJson(c, JSON.stringify(await c.var.library.reading())));

  // A device's own totals. Answers how the record stands, so that a device hears here that it was cleared or turned off.
  routes.put("/days", bodyLimit({ maxSize: 64 * 1024, onError: (c) => invalidBody(c, "there are too many days.") }), async (c) => {
    const body = await readJsonObject(c);
    const days = Array.isArray(body?.days) && body.days.length <= DAYS_KEPT ? body.days.map(readDay) : [null];
    if (!isCount(body?.clears, Number.MAX_SAFE_INTEGER) || !days.every((day) => day !== null)) return invalidBody(c, "send the days one device counted, and which clear they come after.");
    const { on, clears } = await c.var.library.changeReading({ kind: "days", clears: body.clears, days });
    return c.json({ on, clears } satisfies ReadingState);
  });

  routes.put("/on", async (c) => {
    const body = await readJsonObject(c);
    if (typeof body?.on !== "boolean") return invalidBody(c, "send on as true or false.");
    return c.json(await c.var.library.changeReading({ kind: "on", on: body.on }));
  });

  routes.delete("/", async (c) => c.json(await c.var.library.changeReading({ kind: "clear" })));

  return routes;
}
