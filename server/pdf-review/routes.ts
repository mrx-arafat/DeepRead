import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppEnv } from "../app-env.ts";
import { adminOnly, apiError, bookNotFound, invalidBody, invalidId, readJsonObject, sharedReadOnly } from "../http.ts";
import { isReadableBookId, parseSharedBookId } from "../shares.ts";
import type { ReviewJobs } from "./jobs.ts";
import { SettingsError, testReviewEndpoint } from "./settings.ts";
import type { ReviewSettings } from "./settings.ts";

export function reviewRoutes(jobs?: ReviewJobs) {
  const routes = new Hono<AppEnv>();
  routes.get("/:id/review", ownerOnly, async c => {
    const id = c.req.param("id");
    const { library } = c.var;
    const record = await library.review.get(id);
    const requested = c.req.query("page");
    if (requested !== undefined) {
      const page = Number(requested);
      if (!Number.isSafeInteger(page) || page < 1) return invalidBody(c, "Choose a page number.");
      const result = await library.review.page(id, page);
      return result ? c.json(result) : apiError(c, 404, "no_review_page", "This page has no saved review.");
    }
    return c.json({ review: record?.status ?? null });
  });
  routes.post("/:id/review/cancel", ownerOnly, async c => {
    const id = c.req.param("id");
    await c.var.library.review.cancel(id);
    return c.json({ review: (await c.var.library.review.get(id))?.status ?? null });
  });
  routes.post("/:id/review/retry", ownerOnly, async c => {
    const id = c.req.param("id");
    const result = await jobs?.retry(c.var.session?.profile.id ?? "", c.var.library, id);
    if (!result || result === "disabled") return apiError(c, 403, "review_disabled", "PDF review is off for this profile.");
    if (result === "unavailable") return apiError(c, 409, "review_unavailable", "Only a skipped or failed import review can be retried.");
    const url = `/api/books/${id}/review`;
    c.header("Location", url);
    return c.json({ url, review: (await c.var.library.review.get(id))?.status }, 202);
  });
  return routes;
}

const ownerOnly: MiddlewareHandler<AppEnv> = async (c, next) => {
  const id = c.req.param("id");
  if (!id || !isReadableBookId(id)) return invalidId(c);
  if (parseSharedBookId(id)) {
    const shared = await c.var.library.detail(id);
    return shared ? sharedReadOnly(c, shared.sharedBy?.name) : bookNotFound(c);
  }
  if ((await c.var.library.review.get(id)) === undefined) return bookNotFound(c);
  c.header("Cache-Control", "private, no-store");
  return next();
};

export function reviewAdminRoutes(settings: ReviewSettings) {
  const routes = new Hono<AppEnv>();
  routes.use("*", async (c, next) => {
    if (!c.var.session?.actor.admin) return adminOnly(c);
    c.header("Cache-Control", "private, no-store");
    return next();
  });
  routes.get("/", c => c.json(settings.view()));
  routes.put("/", bodyLimit({ maxSize: 32_768, onError: c => invalidBody(c, "The settings are too large.") }), async c => {
    try {
      return c.json(await settings.save(await readJsonObject(c)));
    } catch (error) {
      if (error instanceof SettingsError) return invalidBody(c, error.message);
      throw error;
    }
  });
  routes.post("/test", async c => c.json(await testReviewEndpoint(settings.config())));
  return routes;
}
