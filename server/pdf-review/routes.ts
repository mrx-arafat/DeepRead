import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ReviewChoice } from "../../shared/pdf-review.ts";
import type { AppEnv } from "../app-env.ts";
import { adminOnly, apiError, bookNotFound, invalidBody, invalidId, invalidSettings, readJsonObject, sharedReadOnly } from "../http.ts";
import { isReadableBookId, parseSharedBookId } from "../shares.ts";
import type { ReviewJobs } from "./jobs.ts";
import { SettingsError } from "./settings.ts";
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
    if (!result || result === "disabled") return apiError(c, 403, "review_disabled", "Text checks are not available right now.");
    if (result === "unavailable") return apiError(c, 409, "review_unavailable", "Only a check that did not finish can be tried again.");
    if (result === "started") return apiError(c, 409, "book_started", "You have a place or notes in this book, so its text stays as it is.");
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

export function reviewAdminRoutes({ settings, jobs }: { settings: ReviewSettings; jobs: Pick<ReviewJobs, "last" | "modelWorks"> }) {
  const routes = new Hono<AppEnv>();
  const jsonLimit = bodyLimit({ maxSize: 32_768, onError: c => invalidSettings(c, "The settings are too large.") });
  const view = () => settings.view(jobs.last());
  routes.use("*", async (c, next) => {
    if (!c.var.session?.actor.admin) return adminOnly(c);
    c.header("Cache-Control", "private, no-store");
    return next();
  });
  routes.get("/", async c => c.json(await view()));
  routes.put("/", jsonLimit, async c => {
    try {
      await settings.save(await readJsonObject(c));
    } catch (error) {
      if (error instanceof SettingsError) return apiError(c, 400, "invalid_setting", error.message);
      throw error;
    }
    return c.json(await view());
  });
  // One of the models on the AI services card. It is tried first, so this answers only once it has read the sample or not.
  routes.put("/source", jsonLimit, async c => {
    const body = await readJsonObject(c);
    if (typeof body?.service !== "string" || typeof body.model !== "string") return invalidSettings(c, 'send JSON like {"service": "main", "model": "vendor/model-name"}.');
    const test = await settings.choose({ service: body.service, model: body.model });
    if (!test) return apiError(c, 404, "model_not_found", "That model is not there any more, or its service has no key. Load the page again.");
    if (test.ok) jobs.modelWorks();
    return c.json({ test, settings: await view() } satisfies ReviewChoice);
  });
  routes.post("/test", async c => {
    const test = await settings.test();
    if (test.ok) jobs.modelWorks();
    return c.json(test);
  });
  return routes;
}
